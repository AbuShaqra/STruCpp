// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The blocks an `{attribute 'qualified_only'}` reaches, calls that leave out or
 * nest a declared EN, a global past a base's PRIVATE variable, addresses behind
 * a locked REFERENCE TO, reads of a held block an FB_init sets, and the TASK
 * and program instance forms that are not supported.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT: Partial<CompileOptions> = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};
const IEC3: Partial<CompileOptions> = { dialect: "iec-3" };
const STRICT: Partial<CompileOptions> = { strict: true };

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-blocks-lists-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const messages = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

/** The DINTs `r` of PROGRAM Main after one cycle. */
const run = (
  name: string,
  source: string,
  count: number,
  options: Partial<CompileOptions> = {},
): string => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: name,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (int)p.R[i];
}`,
  }).trim();
};

describe("A VAR_GLOBAL block after a qualified_only one", () => {
  const Q = "{attribute 'qualified_only'}\n";
  const LISTS = `${Q}VAR_GLOBAL a : INT := 1; END_VAR\nVAR_GLOBAL b : INT := 2; END_VAR\n`;
  const main = (value: string): string =>
    `PROGRAM Main\nVAR r : ARRAY[0..0] OF DINT; END_VAR\nr[0] := ${value};\nEND_PROGRAM\n`;

  it.each([
    ["the default set", {}],
    ["--strict", STRICT],
    ["iec-3", IEC3],
  ])("is reached by its bare name in %s", (_what, options) => {
    expect(messages(LISTS + main("b"), options).errors).toEqual([]);
    const own = { additionalSources: [{ fileName: "GVL.st", source: LISTS }] };
    expect(messages(main("b"), { ...options, ...own }).errors).toEqual([]);
  });

  it("leaves the marked block qualified", () => {
    expect(messages(LISTS + main("a")).errors).toEqual([
      "Undeclared variable 'a'",
    ]);
  });

  it("belongs to the list in a file of global lists only, where lists have names", () => {
    const own = { additionalSources: [{ fileName: "GVL.st", source: LISTS }] };
    expect(messages(main("b"), { ...TWINCAT, ...own }).errors).toEqual([
      "Undeclared variable 'b'",
    ]);
    expect(
      messages(main("GVL.a + GVL.b"), { ...TWINCAT, ...own }).errors,
    ).toEqual([]);
    // Beside a POU the file is no list
    expect(messages(LISTS + main("b"), TWINCAT).errors).toEqual([]);
  });

  it.runIf(hasGpp)("is reached in a library, from its program too", () => {
    const lib = compileStlib([{ fileName: "lib.st", source: LISTS }], {
      name: "listlib",
      version: "1.0.0",
      namespace: "listlib",
    });
    expect(lib.errors).toEqual([]);
    expect(
      run("list_library", main("b"), 1, { libraries: [lib.archive] }),
    ).toBe("2");
    expect(run("list_source", LISTS + main("b"), 1)).toBe("2");
  });
});

describe("A call that leaves out a declared EN", () => {
  const FB = (en: string, extra = ""): string => `FUNCTION_BLOCK B
VAR_INPUT EN : BOOL${en}; a : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT EN : BOOL${en}; a : INT; END_VAR
M := a;
END_METHOD
${extra}
o := a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
END_FUNCTION_BLOCK
`;
  const main = (body: string, vars = "b1 : B;"): string =>
    `PROGRAM Main\nVAR ${vars} r : ARRAY[0..1] OF DINT; END_VAR\n${body}\nEND_PROGRAM\n`;
  const omitted = (callee: string): string =>
    `${callee} does not run in this call: its EN has no initial value, so it is FALSE when the call leaves it out; declare EN : BOOL := TRUE or pass EN`;

  const CALLS = "b1(a := 7); r[0] := b1.o; r[1] := b1.M(a := 7);";
  it.each([
    ["the default set", {}],
    ["iec-3", IEC3],
    ["--strict", STRICT],
  ])("warns in %s", (_what, options) => {
    expect(messages(FB("") + main(CALLS), options)).toEqual({
      errors: [],
      warnings: [omitted("'B'"), omitted("METHOD 'M'")],
    });
  });

  it.runIf(hasGpp)("does not run, and runs with a default of TRUE", () => {
    expect(run("en_false", FB("") + main(CALLS), 2)).toBe("0 0");
    expect(run("en_true", FB(" := TRUE") + main(CALLS), 2)).toBe("7 7");
    expect(run("en_plain", FB("") + main(CALLS), 2, TWINCAT)).toBe("7 7");
  });

  it.each([
    ["an instance of a derived block", "d1(a := 7);", "d1 : D;", "'D'"],
    ["no arguments", "b1();", "b1 : B;", "'B'"],
    ["an array element", "bs[1](a := 7);", "bs : ARRAY[0..1] OF B;", "'B'"],
    ["a pointer", "p^(a := 7);", "p : POINTER TO B;", "'B'"],
    [
      "another instance's EN",
      "b1(EN := TRUE); b2(a := 7);",
      "b1, b2 : B;",
      "'B'",
    ],
  ])("warns for %s", (_what, body, vars, callee) => {
    expect(messages(FB("") + main(body, vars)).warnings).toContain(
      omitted(callee),
    );
  });

  it.each([
    ["a default of TRUE", FB(" := TRUE") + main(CALLS)],
    ["a default of FALSE, as written", FB(" := FALSE") + main(CALLS)],
    ["EN passed", FB("") + main("b1(EN := TRUE, a := 7);")],
    ["EN stored before", FB("") + main("b1.EN := TRUE; b1(a := 7);")],
    ["EN kept from another call", FB("") + main("b1(EN := TRUE); b1(a := 7);")],
    [
      "EN in the initial value",
      FB("") + main("b1(a := 7);", "b1 : B := (EN := TRUE);"),
    ],
    [
      "EN of an element in the initial value",
      FB("") +
        main("bs[0](a := 7);", "bs : ARRAY[0..0] OF B := [(EN := TRUE)];"),
    ],
    [
      "EN stored through a pointer",
      FB("") +
        main(
          "p := ADR(b1); p^.EN := TRUE; b1(a := 7);",
          "b1 : B; p : POINTER TO B;",
        ),
    ],
    [
      "EN stored by a METHOD of the block",
      FB("", "METHOD PUBLIC On\nEN := TRUE;\nEND_METHOD") +
        main("b1.On(); b1(a := 7);"),
    ],
  ])("does not warn with %s", (_what, source) => {
    const { errors, warnings } = messages(source);
    expect(errors).toEqual([]);
    expect(warnings.filter((w) => w.includes("does not run"))).toEqual([]);
  });

  it("does not warn with plain_en_eno", () => {
    expect(messages(FB("") + main(CALLS), TWINCAT).warnings).toEqual([]);
  });

  const LIBRARY = {
    name: "enlib",
    version: "1.0.0",
    namespace: "enlib",
  };
  const libraryOf = (source: string, options: Partial<CompileOptions> = {}) => {
    const lib = compileStlib([{ fileName: "lib.st", source }], {
      ...LIBRARY,
      ...options,
    });
    expect(lib.errors).toEqual([]);
    return lib.archive;
  };

  it.each([
    ["compiled in the default set", {}],
    ["compiled in the TwinCAT set", TWINCAT],
  ])("warns for a library's block %s", (_what, options) => {
    const libraries = [libraryOf(FB(""), options)];
    expect(messages(main("b1(a := 7);"), { libraries }).warnings).toEqual([
      omitted("'B'"),
    ]);
    expect(
      messages(main("d1(a := 7);", "d1 : D;"), { libraries }).warnings,
    ).toEqual([omitted("'D'")]);
    const own = "FUNCTION_BLOCK E EXTENDS B\nEND_FUNCTION_BLOCK\n";
    expect(
      messages(own + main("e1(a := 7);", "e1 : E;"), { libraries }).warnings,
    ).toEqual([omitted("'E'")]);
    expect(
      messages(main("b1(a := 7);"), { ...TWINCAT, libraries }).warnings,
    ).toEqual([]);
  });

  it.each([
    ["a default of TRUE", FB(" := TRUE"), "b1(a := 7);", undefined],
    ["a default of FALSE", FB(" := FALSE"), "b1(a := 7);", undefined],
    ["EN passed", FB(""), "b1(EN := TRUE, a := 7);", undefined],
    ["EN stored before", FB(""), "b1.EN := TRUE; b1(a := 7);", undefined],
    [
      "EN stored by a METHOD of the library's block",
      FB("", "METHOD PUBLIC On\nEN := TRUE;\nEND_METHOD"),
      "b1.On(); b1(a := 7);",
      undefined,
    ],
    [
      "EN stored by the library's FUNCTION",
      `${FB("")}FUNCTION TurnOn : BOOL\nVAR_IN_OUT x : B; END_VAR\nx.EN := TRUE;\nEND_FUNCTION\n`,
      "TurnOn(b1); b1(a := 7);",
      undefined,
    ],
    [
      "EN given to a member of the library's block",
      `${FB("")}FUNCTION_BLOCK U\nVAR_OUTPUT inner : B; END_VAR\ninner(EN := TRUE);\nEND_FUNCTION_BLOCK\n`,
      "u1(); u1.inner(a := 7);",
      "u1 : U;",
    ],
    [
      "EN in the default of the library's TYPE",
      `${FB("")}TYPE T : B := (EN := TRUE); END_TYPE\n`,
      "t1(a := 7);",
      "t1 : T;",
    ],
  ])(
    "does not warn for a library's block with %s",
    (_what, source, body, vars) => {
      const { errors, warnings } = messages(main(body, vars), {
        libraries: [libraryOf(source)],
      });
      expect(errors).toEqual([]);
      expect(warnings.filter((w) => w.includes("does not run"))).toEqual([]);
    },
  );

  it("does not warn for the block of an older archive", () => {
    const archive = libraryOf(FB(""));
    for (const fb of archive.manifest.functionBlocks) delete fb.initialInputs;
    expect(
      messages(main("b1(a := 7);"), { libraries: [archive] }).warnings,
    ).toEqual([]);
  });

  it("warns in a METHOD of a library, and of one", () => {
    const lib = compileStlib(
      [
        {
          fileName: "lib.st",
          source:
            FB("") +
            "FUNCTION_BLOCK U\nVAR b1 : B; END_VAR\nb1(a := 1);\nEND_FUNCTION_BLOCK\n",
        },
      ],
      { name: "enlib", version: "1.0.0", namespace: "enlib" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      messages(main("r[1] := b1.M(a := 7);"), { libraries: [lib.archive] })
        .warnings,
    ).toEqual([omitted("METHOD 'M'")]);
  });
});

describe("EN of a call inside an expression", () => {
  const F = `FUNCTION F : INT
VAR_INPUT EN : BOOL; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
F := a;
END_FUNCTION
FUNCTION F2 : INT
VAR_INPUT a : INT; END_VAR
F2 := a;
END_FUNCTION
FUNCTION_BLOCK B
METHOD PUBLIC M : INT
VAR_INPUT EN : BOOL; a : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
`;
  const main = (body: string): string =>
    `${F}PROGRAM Main\nVAR r : INT; ok : BOOL; b : B; END_VAR\n${body}\nEND_PROGRAM\n`;
  const REFUSED =
    "EN/ENO are only supported on a call written as a statement or as the whole right-hand side of an assignment";

  it.each([
    "r := 1 + F(EN := FALSE, a := 2);",
    "r := 1 + F2(EN := FALSE, a := 2);",
    "r := 1 + b.M(EN := FALSE, a := 2);",
    "r := F2(a := F(EN := FALSE, a := 2));",
    "IF F(EN := TRUE, a := 2) = 2 THEN r := 1; END_IF;",
  ])("refuses %s", (body) => {
    for (const options of [{}, IEC3, STRICT]) {
      expect(messages(main(body), options).errors).toEqual([REFUSED]);
    }
  });

  it("takes a declared EN there with plain_en_eno, not another", () => {
    const declared = main("r := 1 + F(EN := FALSE, a := 2);");
    const other = main("r := 1 + F2(EN := FALSE, a := 2);");
    expect(messages(declared, TWINCAT).errors).toEqual([]);
    expect(messages(other, TWINCAT).errors).toEqual([REFUSED]);
  });

  it("takes a declared ENO, and a declared EN by place, there", () => {
    const body =
      "r := 1 + b.M(TRUE, 2); IF G(a := 2, ENO => ok) = 2 THEN r := 1; END_IF;";
    const g = `FUNCTION G : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
G := a;
END_FUNCTION
`;
    expect(messages(g + main(body)).errors).toEqual([]);
  });

  it("takes both as a statement and as a whole right-hand side", () => {
    const body = `F(EN := TRUE, a := 1, ENO => ok); r := F(EN := TRUE, a := 1); r := F2(EN := ok, a := 1, ENO => ok);`;
    expect(messages(main(body)).errors).toEqual([]);
  });
});

describe("A global a base's PRIVATE variable has the name of", () => {
  const SOURCE = `VAR_GLOBAL x : INT := 5; t : T; n : INT; END_VAR
VAR_GLOBAL CONSTANT k : INT := 3; END_VAR
FUNCTION_BLOCK T
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR PRIVATE x : INT := 9; k : INT := 8; t : INT; n : INT; END_VAR
METHOD PUBLIC Own : INT
Own := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS C
VAR_OUTPUT w : INT; seen : INT; sum : INT; END_VAR
VAR y : INT := x; END_VAR
METHOD PUBLIC G : INT
x := x + 1;
G := x * 10 + k;
END_METHOD
METHOD PUBLIC L : INT
VAR x : INT := 2; END_VAR
L := x;
END_METHOD
PROPERTY PUBLIC P : INT
GET
P := x;
END_GET
END_PROPERTY
t(i := x);
w := t.o;
seen := y;
FOR n := 1 TO 3 DO sum := sum + n; END_FOR;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d1 : D; r : ARRAY[0..7] OF DINT; END_VAR
r[0] := d1.G();
r[1] := d1.L();
r[2] := d1.Own();
r[3] := x;
d1();
r[4] := d1.w;
r[5] := d1.seen;
r[7] := d1.sum;
r[6] := d1.P;
END_PROGRAM
`;

  it.runIf(hasGpp).each([
    ["the default set", "past_default", {}],
    ["TwinCAT", "past_twincat", TWINCAT],
  ])("is what the derived block names in %s", (_what, name, options) => {
    expect(run(name, SOURCE, 8, options)).toBe("63 2 9 6 7 5 6 6");
  });

  it("is accepted under iec-3 and --strict", () => {
    const plain = SOURCE.replace(
      /PROPERTY PUBLIC[^]*END_PROPERTY\n/,
      "",
    ).replace("r[6] := d1.P;", "");
    expect(messages(plain, IEC3).errors).toEqual([]);
    expect(messages(SOURCE, STRICT).errors).toEqual([]);
  });

  it("does not make the PRIVATE variable itself visible", () => {
    const source = SOURCE.replace("x : INT := 5; t", "t").replace(
      "r[3] := x",
      "",
    );
    const { errors } = messages(source);
    expect(errors).toContain(
      "'x' is a PRIVATE variable of FUNCTION_BLOCK 'B'; only 'B' itself can access it",
    );
  });
});

describe("The address of an element behind a REFERENCE TO", () => {
  it.runIf(hasGpp)(
    "is the element's, its index read once before the lock",
    () => {
      const source = `FUNCTION TickN : DINT
VAR_EXTERNAL n : DINT; END_VAR
n := n + 1; TickN := 1;
END_FUNCTION
TYPE S2 : STRUCT a : DINT; b : DINT; END_STRUCT
ST2 : STRUCT arr : ARRAY[0..2] OF DINT; s : ARRAY[0..2] OF S2; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gst : ST2; n : DINT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL gst : ST2; n : DINT; END_VAR
VAR lr : REFERENCE TO ST2; lm : REFERENCE TO DINT; p, q : POINTER TO DINT; v : REF_TO DINT; r : ARRAY[0..4] OF DINT; END_VAR
lr REF= gst;
p := ADR(lr.arr[TickN()]);
p^ := 4;
q := ADR(lr.s[TickN()].b);
q^ := 5;
lm REF= lr.arr[TickN() + 1];
lm := 6;
v := REF(lr.s[TickN()].a);
v^ := 7;
r[0] := gst.arr[1]; r[1] := gst.s[1].b; r[2] := gst.arr[2]; r[3] := gst.s[1].a; r[4] := n;
END_PROGRAM
`;
      const r = compile(source, { headerFileName: "generated.hpp" });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "locked_address",
        mainCode: `#include "generated.hpp"
#include <iostream>
strucpp::Configuration_CFG g_config;
int main() {
  g_config.P.run();
  for (int i = 0; i < 5; i++) std::cout << (i ? " " : "") << (int)g_config.P.R[i];
}`,
      });
      expect(out.trim()).toBe("4 5 6 7 4");
    },
  );
});

describe("An FB_init that reads a block a later instance holds", () => {
  const source = (read: string): string => `TYPE SN : STRUCT m : N; END_STRUCT
NA : N;
AN : ARRAY[0..1, 0..1] OF N;
END_TYPE
FUNCTION_BLOCK N
VAR_OUTPUT z : INT := 1; y : INT := 3; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
z := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK G0
VAR_OUTPUT inner : NA; arr : ARRAY[0..1] OF N; s : SN; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS G0
END_FUNCTION_BLOCK
FUNCTION_BLOCK A
VAR_OUTPUT w : INT; END_VAR
METHOD PUBLIC FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
w := ${read};
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g0 : G; aa : A; gg : G; ga : ARRAY[0..1] OF N; gs : SN; gn : AN; END_VAR
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; END_VAR
r[0] := aa.w;
END_PROGRAM
`;

  it.each([
    ["gg.inner.z", "gg"],
    ["gg.arr[1].z", "gg"],
    ["gg.s.m.z", "gg"],
    ["ga[1].z", "ga"],
    ["gs.m.z", "gs"],
    ["gn[1, 0].z", "gn"],
  ])("is warned of for %s", (read, writer) => {
    const { errors, warnings } = messages(source(read), TWINCAT);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      expect.stringMatching(
        new RegExp(
          `^The FB_init of 'aa' reads '${writer}\\S+' before the FB_init of '${writer}', declared after it, sets it`,
        ),
      ),
    ]);
  });

  it.each(["gg.inner.y", "gg.arr[1].y", "gs.m.y", "g0.inner.z"])(
    "is not warned of for %s",
    (read) => {
      expect(messages(source(read), TWINCAT)).toEqual({
        errors: [],
        warnings: [],
      });
    },
  );

  it.runIf(hasGpp)("reads the initial value then", () => {
    expect(run("init_later", source("gg.inner.z"), 1, TWINCAT)).toBe("1");
    expect(run("init_earlier", source("g0.inner.z"), 1, TWINCAT)).toBe("5");
  });
});

describe("Forms of a CONFIGURATION that are not supported", () => {
  const config = (task: string, instance: string): string => `CONFIGURATION Cfg
VAR_GLOBAL iv : TIME := T#20ms; lv : LTIME; n : INT; s : BOOL; END_VAR
RESOURCE R ON PLC
TASK T1(${task});
${instance}
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR_OUTPUT every : TIME; END_VAR
VAR r : DINT; END_VAR
r := 1;
END_PROGRAM
`;
  const PLAIN = "PROGRAM P1 WITH T1 : Main;";

  it.each([
    ["iv", "iv"],
    ["(lv)", "lv"],
    ["P1.every", "P1.every"],
    ["%MD4", "%MD4"],
  ])("says that INTERVAL := %s is not supported", (value, name) => {
    for (const options of [{}, IEC3]) {
      expect(
        messages(config(`INTERVAL := ${value}, PRIORITY := 1`, PLAIN), options)
          .errors,
      ).toEqual([
        `Task 'T1' INTERVAL from the variable '${name}' is not supported; give it a literal, a CONSTANT global, or a calculation of them`,
      ]);
    }
  });

  it.each([
    ["INTERVAL := n", "INTERVAL must be a constant expression of type TIME"],
    [
      "INTERVAL := iv * 2",
      "INTERVAL must be a constant expression of type TIME",
    ],
    ["PRIORITY := n", "PRIORITY must be a constant expression of type UINT"],
  ])("keeps the message for %s", (task, message) => {
    expect(messages(config(task, PLAIN)).errors).toEqual([
      expect.stringContaining(message),
    ]);
  });

  it.each(["RETAIN", "NON_RETAIN"])("refuses PROGRAM %s P2 once", (word) => {
    const wanted = `${word} of program instance 'P2' is not supported; declare the variables of the PROGRAM ${word}`;
    for (const options of [{}, IEC3, TWINCAT]) {
      for (const instance of [
        `PROGRAM ${word} P2 WITH T1 : Main;`,
        `PROGRAM ${word}\n P2 WITH T1 : Main;`,
      ]) {
        const { errors } = messages(
          config("INTERVAL := T#1ms, PRIORITY := 1", instance),
          options,
        );
        expect(errors).toEqual([wanted]);
      }
    }
    expect(
      messages(
        config(
          "INTERVAL := T#1ms, PRIORITY := 1",
          `PROGRAM ${word} P2 : Main;`,
        ),
      ).errors,
    ).toEqual([wanted]);
  });

  it("keeps NON_RETAIN as the name of an instance or a PROGRAM", () => {
    expect(
      messages(
        config(
          "INTERVAL := T#1ms, PRIORITY := 1",
          "PROGRAM NON_RETAIN WITH T1 : Main;",
        ),
      ).errors,
    ).toEqual([]);
    expect(
      messages(
        "PROGRAM Non_Retain\nVAR r : INT; END_VAR\nlbl: r := 1;\nEND_PROGRAM\n",
      ).errors,
    ).toEqual([]);
  });
});

describe("The stale check of docs:dialect", () => {
  const ROOT = path.resolve(__dirname, "../..");
  const FILES = {
    features: ["src/dialect/features.ts", "dist/dialect/features.js"],
    profiles: ["src/dialect/profiles.ts", "dist/dialect/profiles.js"],
  } as const;

  /** Run the check in a copy whose files are `times` seconds old or new. */
  const check = (name: string, times: Record<string, number>): string => {
    const root = path.join(tempDir, name);
    const script = "scripts/generate-dialect-docs.mjs";
    for (const dir of ["scripts", "src/dialect", "docs", "dialects"]) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
    fs.cpSync(
      path.join(ROOT, "dist/dialect"),
      path.join(root, "dist/dialect"),
      {
        recursive: true,
      },
    );
    for (const file of [
      script,
      FILES.features[0],
      FILES.profiles[0],
      "docs/DIALECTS.md",
      "docs/DIALECT_FEATURES.md",
      "dialects/twincat3.json",
    ]) {
      fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
    }
    for (const [file, time] of Object.entries(times)) {
      fs.utimesSync(path.join(root, file), time, time);
    }
    const r = spawnSync(
      process.execPath,
      [path.join(root, script), "--check"],
      {
        encoding: "utf-8",
      },
    );
    return r.status === 0 ? "current" : r.stderr.trim();
  };

  it("compares each source with its own output", () => {
    const [features, featuresJs] = FILES.features;
    const [profiles, profilesJs] = FILES.profiles;
    // features.ts changed and built; profiles.js is as old as its source
    expect(
      check("built", {
        [profiles]: 1000,
        [profilesJs]: 1001,
        [features]: 2000,
        [featuresJs]: 2001,
      }),
    ).toBe("current");
    expect(
      check("stale", {
        [profiles]: 1000,
        [profilesJs]: 3000,
        [features]: 2000,
        [featuresJs]: 1999,
      }),
    ).toContain("dist/dialect is stale (newer src/dialect/features.ts)");
  });
});
