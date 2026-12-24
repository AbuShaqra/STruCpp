// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What a METHOD called on a PROPERTY of the block itself, `itf.Clear()`, gives: its type, and what follows it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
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
PROPERTY Prg : I_X GET Prg := _x; END_GET END_PROPERTY
PROPERTY PrgR : REFERENCE TO FB_X GET PrgR REF= _x; END_GET END_PROPERTY
`;

/** PROGRAMs named as PROPERTYs of FB_H, with METHODs of the same names and other signatures. */
const PROGRAMS = ["Prg", "PrgR"]
  .map(
    (name) => `PROGRAM ${name}
METHOD Clear : INT Clear := 1; END_METHOD
METHOD Me : INT Me := 1; END_METHOD
METHOD Add : STRING VAR_INPUT q : STRING; END_VAR Add := q; END_METHOD
END_PROGRAM
`,
  )
  .join("");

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

/** `_x` is the form that worked before; `dup` has a global's name, `Prg` and `PrgR` a PROGRAM's. */
const RECEIVERS = [
  "_x",
  "itf",
  "r",
  "dup",
  "Prg",
  "PrgR",
  "THIS^.itf",
  "THIS^.r",
];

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
${PROGRAMS}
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

  it("gives the result under its own name a type", () => {
    // `Prg` has a PROGRAM's name
    const results = ["Fi", "Fr", "Mi", "Mr", "Prg"];
    const size = results.length * CASES.length;
    const pou = (kind: string, name: string, r: number): string => {
      const byReference = name.endsWith("r");
      return `${kind} ${name} : ${byReference ? "REFERENCE TO FB_X" : "I_X"}
VAR_IN_OUT _x : FB_X; out : ARRAY[0..${size - 1}] OF STRING; END_VAR
VAR b : BOOL; i : INT; s : STRING; END_VAR
${name} ${byReference ? "REF=" : ":="} _x;
${CASES.map(
  ([, code], c) =>
    `b := FALSE; s := ''; ${code.replaceAll("@", name)} IF b THEN s := 'TRUE'; END_IF out[${r * CASES.length + c}] := s;`,
).join("\n")}
END_${kind}`;
    };
    const result = compile(
      `${DECLARATIONS}
END_FUNCTION_BLOCK
${pou("FUNCTION", "Fi", 0)}
${pou("FUNCTION", "Fr", 1)}
FUNCTION_BLOCK FB_M
${pou("METHOD", "Mi", 2)}
${pou("METHOD", "Mr", 3)}
${pou("METHOD", "Prg", 4)}
END_FUNCTION_BLOCK
${PROGRAMS}
PROGRAM Main
VAR m : FB_M; x : FB_X; out : ARRAY[0..${size - 1}] OF STRING; END_VAR
Fi(x, out); Fr(x, out); m.Mi(x, out); m.Mr(x, out); m.Prg(x, out);
END_PROGRAM
`,
      { ...TWINCAT_PROFILE, headerFileName: "generated.hpp" },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "propcall_result",
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${size}; i++) std::cout << prog.OUT[i].get().c_str() << "\\n";
}
`,
    });
    expect(output.split(/\r?\n/).slice(0, size)).toEqual(
      results.flatMap(() => CASES.map(([, , value]) => value)),
    );
  });

  it("checks a call on the result under its own name", () => {
    const messages = (code: string): string[] =>
      compile(
        `${DECLARATIONS}
METHOD Val : REFERENCE TO FB_X Val REF= _x; ${code} END_METHOD
Val();
END_FUNCTION_BLOCK
PROGRAM Main VAR h : FB_H; END_VAR h(); END_PROGRAM`,
        TWINCAT_PROFILE,
      ).errors.map((e) => e.message);
    for (const call of [
      "Add('text')",
      "Add(z := 1)",
      "Missing()",
      "Clear().Missing()",
    ]) {
      const expected = messages(`_x.${call};`);
      expect([call, expected.length]).toEqual([call, 1]);
      expect([call, messages(`Val.${call};`)]).toEqual([call, expected]);
    }
  });

  it("checks the call as one on a variable", () => {
    const messages = (body: string): string[] =>
      compile(
        `${DECLARATIONS} ${body} END_FUNCTION_BLOCK ${PROGRAMS} PROGRAM Main VAR h : FB_H; END_VAR h(); END_PROGRAM`,
        TWINCAT_PROFILE,
      ).errors.map((e) => e.message);
    const named = (on: string): string[] =>
      messages(`${on}.Missing();`).map((m) => m.replaceAll(`'${on}'`, "'@'"));
    expect(named("itf")).toHaveLength(1);
    expect(named("Prg")).toEqual(named("itf"));
    expect(messages("_x.Add('text');")).toHaveLength(1);
    for (const on of ["itf", "Prg", "PrgR"]) {
      expect(messages(`${on}.Add('text');`)).toEqual(
        messages("_x.Add('text');"),
      );
    }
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

const ACCESS_BLOCK = `FUNCTION_BLOCK FB_P
VAR x : INT; END_VAR
METHOD PUBLIC Pub : INT Pub := 1; END_METHOD
METHOD PRIVATE Priv : INT Priv := 2; END_METHOD
METHOD PROTECTED Prot : INT Prot := 3; END_METHOD
END_FUNCTION_BLOCK
`;

describe("the access of a METHOD called on a member of the block", () => {
  const library = compileStlib(
    [{ source: ACCESS_BLOCK, fileName: "access.st" }],
    { name: "access-lib", version: "1.0.0", namespace: "access" },
  );
  const errorsOf = (body: string, fromLibrary: boolean): string[] =>
    compile(
      `${fromLibrary ? "" : ACCESS_BLOCK}
TYPE T_P : FB_P; T_R : REFERENCE TO FB_P; END_TYPE
FUNCTION_BLOCK FB_H
VAR _n : FB_P; i : INT; END_VAR
PROPERTY p : REFERENCE TO FB_P GET p REF= _n; END_GET END_PROPERTY
PROPERTY pAlias : REFERENCE TO T_P GET pAlias REF= _n; END_GET END_PROPERTY
PROPERTY pRef : T_R GET pRef REF= _n; END_GET END_PROPERTY
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR h : ${body.includes("FB_D") ? "FB_D" : "FB_H"}; END_VAR h(); END_PROGRAM`,
      {
        ...TWINCAT_PROFILE,
        ...(fromLibrary ? { libraries: [library.archive!] } : {}),
      },
    ).errors.map((e) => e.message);

  const RECEIVERS_OF_P = ["p", "pAlias", "pRef", "THIS^.p"];
  const derived = "END_FUNCTION_BLOCK FUNCTION_BLOCK FB_D EXTENDS FB_H ";

  it.each([
    ["the sources", false],
    ["a library", true],
  ])("is checked on a PROPERTY for a block of %s", (_from, fromLibrary) => {
    expect(library.success).toBe(true);
    for (const method of ["Priv", "Prot"]) {
      const expected = errorsOf(`i := _n.${method}();`, fromLibrary);
      expect(expected).toHaveLength(1);
      expect(expected[0]).toMatch(/^Cannot call (PRIVATE|PROTECTED) method/);
      for (const on of RECEIVERS_OF_P) {
        for (const code of [`i := ${on}.${method}();`, `${on}.${method}();`]) {
          expect([code, errorsOf(code, fromLibrary)]).toEqual([code, expected]);
        }
      }
      for (const on of [...RECEIVERS_OF_P, "_n"]) {
        const code = `${derived} i := ${on}.${method}();`;
        expect([code, errorsOf(code, fromLibrary)]).toEqual([
          code,
          expected.map((m) => m.replace("'FB_H'", "'FB_D'")),
        ]);
      }
    }
    for (const on of RECEIVERS_OF_P) {
      expect(errorsOf(`i := ${on}.Pub();`, fromLibrary)).toEqual([]);
    }
  });

  it("lets a block call its own PRIVATE METHOD on another instance", () => {
    expect(
      errorsOf(
        "METHOD PRIVATE Own : INT Own := 1; END_METHOD PROPERTY me : REFERENCE TO FB_H GET me REF= THIS^; END_GET END_PROPERTY i := me.Own();",
        false,
      ),
    ).toEqual([]);
  });
});

describe("a METHOD called on a PROPERTY without a GET", () => {
  const BASE = `FUNCTION_BLOCK FB_N
METHOD PUBLIC Num : INT Num := 1; END_METHOD
METHOD PUBLIC Me : REFERENCE TO FB_N Me REF= THIS^; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_S
VAR _n : FB_N; END_VAR
VAR_OUTPUT i : INT; END_VAR
PROPERTY PUBLIC so : REFERENCE TO FB_N SET _n := so; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;
  const library = compileStlib([{ source: BASE, fileName: "base.st" }], {
    name: "base-lib",
    version: "1.0.0",
    namespace: "baselib",
  });
  const errorsOf = (
    members: string,
    body: string,
    fromLibrary = false,
  ): string[] =>
    compile(
      `${fromLibrary ? "" : BASE}
FUNCTION_BLOCK FB_H EXTENDS FB_S
${members}
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR h : ${members.includes("FB_D") ? "FB_D" : "FB_H"}; END_VAR h(); END_PROGRAM`,
      {
        ...TWINCAT_PROFILE,
        ...(fromLibrary ? { libraries: [library.archive!] } : {}),
      },
    ).errors.map((e) => e.message);
  const own =
    "PROPERTY mine : REFERENCE TO FB_N SET _n := mine; END_SET END_PROPERTY";

  it.each([
    "i := @.Num();",
    "@.Num();",
    "i := @.Me().Num();",
    "i := ABS(@.Num());",
  ])("is refused: %s", (code) => {
    expect(library.success).toBe(true);
    for (const on of ["mine", "THIS^.mine"]) {
      expect(errorsOf(own, code.replaceAll("@", on))).toEqual([
        "Property 'mine' of 'FB_H' has no GET accessor",
      ]);
    }
    for (const fromLibrary of [false, true]) {
      expect(errorsOf("", code.replaceAll("@", "so"), fromLibrary)).toEqual([
        "Property 'so' of 'FB_H' has no GET accessor",
      ]);
    }
  });

  it("is taken in its SET, for a nearer variable and with a base's GET", () => {
    expect(
      errorsOf(
        `PROPERTY mine : REFERENCE TO FB_N SET i := mine.Num(); END_SET END_PROPERTY
METHOD Go VAR so : FB_N; END_VAR i := so.Num(); END_METHOD`,
        "Go(); mine REF= _n;",
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        `PROPERTY rw : REFERENCE TO FB_N GET rw REF= _n; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_D EXTENDS FB_H
PROPERTY rw : REFERENCE TO FB_N SET _n := rw; END_SET END_PROPERTY`,
        "i := rw.Num();",
      ),
    ).toEqual([]);
  });
});

describe.skipIf(!hasGpp)(
  "a GET that stores an instance in an INTERFACE",
  () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-propitf-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const TYPES = `INTERFACE I_N
METHOD Add : I_N VAR_INPUT n : INT; END_VAR END_METHOD
METHOD Num : INT END_METHOD
END_INTERFACE
TYPE T_A : ARRAY[1..2] OF I_N; END_TYPE
TYPE T_S : STRUCT itf : I_N; n : INT; END_STRUCT END_TYPE
TYPE T_AS : ARRAY[1..2] OF T_S; END_TYPE
FUNCTION_BLOCK FB_N IMPLEMENTS I_N
VAR v : INT; END_VAR
METHOD PUBLIC Add : I_N VAR_INPUT n : INT; END_VAR v := v + n; Add := THIS^; END_METHOD
METHOD PUBLIC Num : INT Num := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION CallIt : INT VAR_INPUT itf : I_N; END_VAR CallIt := itf.Add(1).Num(); END_FUNCTION
`;
    const library = compileStlib([{ source: TYPES, fileName: "types.st" }], {
      name: "types-lib",
      version: "1.0.0",
      namespace: "typeslib",
    });

    /** PROPERTYs, statements and the INT they leave in `i`; `_n` counts from 0. */
    const GETTERS: [string, string, string, number][] = [
      [
        "an ARRAY",
        "PROPERTY p : ARRAY[1..2] OF I_N GET p[1] := _n; p[2] := _n; END_GET END_PROPERTY",
        "p[1].Add(3); i := p[2].Add(4).Num();",
        7,
      ],
      [
        "an ARRAY, on THIS",
        "PROPERTY p : ARRAY[1..2] OF I_N GET p[1] := _n; END_GET END_PROPERTY",
        "THIS^.p[1].Add(3); i := THIS^.p[1].Num();",
        3,
      ],
      [
        "an ARRAY with constant bounds",
        "PROPERTY p : ARRAY[1..cN] OF I_N GET p[cN] := _n; END_GET END_PROPERTY",
        "i := p[cN].Add(3).Num();",
        3,
      ],
      [
        "an ARRAY of ARRAYs",
        "PROPERTY p : ARRAY[1..2] OF ARRAY[0..1] OF I_N GET p[2][1] := _n; END_GET END_PROPERTY",
        "i := p[2][1].Add(3).Num();",
        3,
      ],
      [
        "an ARRAY literal",
        "PROPERTY p : ARRAY[1..2] OF I_N GET p := [_n, _n]; END_GET END_PROPERTY",
        "p[1].Add(3); i := p[2].Num();",
        3,
      ],
      [
        "an ARRAY TYPE",
        "PROPERTY p : T_A GET p[1] := _n; END_GET END_PROPERTY",
        "i := p[1].Add(3).Num();",
        3,
      ],
      [
        "a STRUCT",
        "PROPERTY p : T_S GET p.itf := _n; p.n := 5; END_GET END_PROPERTY",
        "p.itf.Add(3); i := p.itf.Num() + p.n;",
        8,
      ],
      [
        "an ARRAY of STRUCTs",
        "PROPERTY p : T_AS GET p[2].itf := _n; END_GET END_PROPERTY",
        "i := p[2].itf.Add(3).Num();",
        3,
      ],
      [
        "a global",
        "PROPERTY p : INT GET gItf := _n; p := 1; END_GET END_PROPERTY",
        "i := p; gItf.Add(3); i := i + _n.Num();",
        4,
      ],
      [
        "an element of a global",
        "PROPERTY p : INT GET gArr[2] := _n; p := 1; END_GET END_PROPERTY",
        "i := p; gArr[2].Add(3); i := i + _n.Num();",
        4,
      ],
      [
        "the input of a FUNCTION",
        "PROPERTY p : INT GET p := CallIt(_n) + CallIt(itf := _n); END_GET END_PROPERTY",
        "i := p;",
        3,
      ],
    ];

    it.each([
      ["the sources", false],
      ["a library", true],
    ])("builds with the types of %s", (_from, fromLibrary) => {
      expect(library.success).toBe(true);
      const source = `${fromLibrary ? "" : TYPES}
VAR_GLOBAL CONSTANT cN : INT := 3; END_VAR
VAR_GLOBAL gItf : I_N; gArr : ARRAY[1..2] OF I_N; END_VAR
${GETTERS.map(
  ([, property, code], n) => `FUNCTION_BLOCK FB_${n}
VAR _n : FB_N; END_VAR
VAR_OUTPUT i : INT; END_VAR
${property}
${code}
END_FUNCTION_BLOCK`,
).join("\n")}
PROGRAM Main
VAR out : ARRAY[0..${GETTERS.length - 1}] OF INT; ${GETTERS.map((_, n) => `f${n} : FB_${n};`).join(" ")} END_VAR
${GETTERS.map((_, n) => `f${n}(i => out[${n}]);`).join("\n")}
END_PROGRAM
`;
      const result = compile(source, {
        ...TWINCAT_PROFILE,
        headerFileName: "generated.hpp",
        ...(fromLibrary ? { libraries: [library.archive!] } : {}),
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const output = compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `propitf_${fromLibrary ? "lib" : "src"}`,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${GETTERS.length}; i++) std::cout << prog.OUT[i].get() << "\\n";
}
`,
      });
      const lines = output.split(/\r?\n/);
      expect(GETTERS.map(([name], n) => `${name}: ${lines[n]}`)).toEqual(
        GETTERS.map(([name, , , value]) => `${name}: ${value}`),
      );
    });
  },
);
