// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What a METHOD called on a PROPERTY of the block itself, `itf.Clear()`, gives: its type, and what follows it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT_PROFILE = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features,
};

const DECLARATIONS = `
VAR_GLOBAL CONSTANT cName : STRING := 'abc'; END_VAR
VAR_GLOBAL dup : INT := 77; END_VAR
INTERFACE I_X
METHOD Clear : I_X END_METHOD
METHOD Now : DT END_METHOD
METHOD Me : REFERENCE TO FB_X END_METHOD
METHOD AddString : I_X VAR_IN_OUT CONSTANT s : STRING(80); END_VAR END_METHOD
METHOD Add : I_X VAR_INPUT n : INT; END_VAR VAR_OUTPUT o : INT; END_VAR END_METHOD
PROPERTY Done : BOOL GET END_GET END_PROPERTY
PROPERTY Level : INT GET END_GET SET END_SET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_X IMPLEMENTS I_X
VAR_OUTPUT log : STRING; count, lev : INT; END_VAR
METHOD Clear : I_X log := ''; count := 0; Clear := THIS^; END_METHOD
METHOD Now : DT Now := DT#2024-01-02-03:04:05; END_METHOD
METHOD Me : REFERENCE TO FB_X Me REF= THIS^; END_METHOD
METHOD AddString : I_X VAR_IN_OUT CONSTANT s : STRING(80); END_VAR log := CONCAT(log, s); AddString := THIS^; END_METHOD
METHOD Add : I_X VAR_INPUT n : INT; END_VAR VAR_OUTPUT o : INT; END_VAR count := count + n; o := count; Add := THIS^; END_METHOD
PROPERTY Done : BOOL GET Done := log = ''; END_GET END_PROPERTY
PROPERTY Level : INT GET Level := lev; END_GET SET lev := Level; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_H
VAR _x : FB_X; END_VAR
PROPERTY itf : I_X GET itf := _x; END_GET END_PROPERTY
PROPERTY r : REFERENCE TO FB_X GET r REF= _x; END_GET END_PROPERTY
PROPERTY dup : I_X GET dup := _x; END_GET END_PROPERTY
`;

/** Statements on `@`, the receiver; `s` is the STRING each case leaves. */
const CASES: [string, string, string][] = [
  ["a PROPERTY of the result", "b := @.Clear().Done;", "TRUE"],
  ["a longer chain", "b := @.Clear().Clear().Clear().Done;", "TRUE"],
  ["through a REFERENCE TO result", "b := @.Me().Clear().Done;", "TRUE"],
  [
    "the result's DT in TO_STRING",
    "s := TO_STRING(@.Clear().Now());",
    "DT#2024-01-02-03:04:05",
  ],
  [
    "a constant for a VAR_IN_OUT CONSTANT",
    "@.Clear().AddString(cName).AddString('x'); s := _x.log;",
    "abcx",
  ],
  [
    "inputs and outputs",
    "@.Clear().Add(5).Add(n := 2, o => i); s := TO_STRING(i);",
    "7",
  ],
  [
    "the setter of the result",
    "@.Clear().Level := 4; s := TO_STRING(@.Clear().Level);",
    "4",
  ],
];

/** `_x` is the form that worked before; `dup` has a global's name. */
const RECEIVERS = ["_x", "itf", "r", "dup", "THIS^.itf", "THIS^.r"];

describe.skipIf(!hasGpp)("a METHOD called on a PROPERTY of the block", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-propcall-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["in the block that declares it", "", ""],
    [
      "in a derived block",
      "END_FUNCTION_BLOCK FUNCTION_BLOCK FB_D EXTENDS FB_H",
      "",
    ],
  ])("gives its result a type %s", (_where, derived) => {
    const checks = RECEIVERS.flatMap((on) =>
      CASES.map(([, code]) => code.replaceAll("@", on)),
    );
    const block = derived === "" ? "FB_H" : "FB_D";
    const source = `${DECLARATIONS}
${derived}
VAR_OUTPUT out : ARRAY[0..${checks.length - 1}] OF STRING; END_VAR
VAR b : BOOL; i : INT; s : STRING; END_VAR
${checks
  .map(
    (code, n) =>
      `b := FALSE; s := ''; ${code} IF b THEN s := 'TRUE'; END_IF out[${n}] := s;`,
  )
  .join("\n")}
END_FUNCTION_BLOCK
PROGRAM Main VAR h : ${block}; END_VAR h(); END_PROGRAM
`;
    const result = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `propcall_${block}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${checks.length}; i++) std::cout << prog.H.OUT[i].get().c_str() << "\\n";
}
`,
    });
    const expected = RECEIVERS.flatMap((on) =>
      CASES.map(([name, , value]) => `${on}, ${name}: ${value}`),
    );
    const lines = output.split(/\r?\n/);
    expect(
      RECEIVERS.flatMap((on, r) =>
        CASES.map(
          ([name], c) => `${on}, ${name}: ${lines[r * CASES.length + c]}`,
        ),
      ),
    ).toEqual(expected);
  });

  it("checks the call as one on a variable", () => {
    const messages = (body: string): string[] =>
      compile(
        `${DECLARATIONS} ${body} END_FUNCTION_BLOCK PROGRAM Main VAR h : FB_H; END_VAR h(); END_PROGRAM`,
        TWINCAT_PROFILE,
      ).errors.map((e) => e.message);
    const named = (on: string): string[] =>
      messages(`${on}.Missing();`).map((m) => m.replaceAll(`'${on}'`, "'@'"));
    expect(named("itf")).toHaveLength(1);
    expect(messages("itf.Add('text');")).toEqual(messages("_x.Add('text');"));
  });

  /** A library made from a manual, which leaves out the CONSTANT of `Add`. */
  const ARGS = `
INTERFACE I_Args
METHOD Clear : I_Args END_METHOD
METHOD Add : I_Args VAR_IN_OUT value : STRING; END_VAR END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Args IMPLEMENTS I_Args
VAR_OUTPUT log : STRING; END_VAR
METHOD Clear : I_Args log := ''; Clear := THIS^; END_METHOD
METHOD Add : I_Args VAR_IN_OUT value : STRING; END_VAR log := CONCAT(log, value); value := 'set'; Add := THIS^; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Msg
VAR_OUTPUT a : FB_Args; END_VAR
PROPERTY PUBLIC args : I_Args GET args := a; END_GET END_PROPERTY
END_FUNCTION_BLOCK`;
  const ON_LIBRARY: [string, string][] = [
    ["i.Clear().Add(K); s := f.log;", "abc"],
    ["own.Clear().Add(K).Add('x'); s := f.log;", "abcx"],
    ["own.Clear(); own.Add(K); s := f.log;", "abc"],
    ["m.args.Clear().Add(K).Add(K); s := m.a.log;", "abcabc"],
    ["v := 'v'; m.args.Clear().Add(v); s := CONCAT(m.a.log, v);", "vset"],
    ["s := K;", "abc"],
  ];

  it("takes a constant for the VAR_IN_OUT of a library's INTERFACE", () => {
    const library = compileStlib([{ source: ARGS, fileName: "args.st" }], {
      name: "ArgLib",
      version: "1.0.0",
      namespace: "arglib",
      ...TWINCAT_PROFILE,
    });
    expect(library.errors).toEqual([]);
    const build = (features: string[]): ReturnType<typeof compile> =>
      compile(
        `VAR_GLOBAL CONSTANT K : STRING := 'abc'; END_VAR
FUNCTION_BLOCK FB_L
VAR_OUTPUT out : ARRAY[0..${ON_LIBRARY.length - 1}] OF STRING; END_VAR
VAR f : FB_Args; i : I_Args := f; m : FB_Msg; s, v : STRING; END_VAR
PROPERTY own : I_Args GET own := f; END_GET END_PROPERTY
${ON_LIBRARY.map(([code], n) => `${code} out[${n}] := s;`).join("\n")}
END_FUNCTION_BLOCK
PROGRAM Main VAR h : FB_L; END_VAR h(); END_PROGRAM`,
        {
          features,
          headerFileName: "generated.hpp",
          libraries: [library.archive],
        },
      );
    const { features } = TWINCAT_PROFILE;
    const result = build(features);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "propcall_library",
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${ON_LIBRARY.length}; i++) std::cout << prog.H.OUT[i].get().c_str() << "\\n";
}
`,
    });
    expect(output.trim().split(/\r?\n/)).toEqual(ON_LIBRARY.map(([, v]) => v));
    const refused = build([...features, "-library_inout_arguments"]).errors.map(
      (e) => e.message,
    );
    expect(refused).toContain(
      "VAR_IN_OUT 'value' must be bound to a variable, not the constant 'K'",
    );
  });
});
