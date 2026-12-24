/**
 * What the start-up order of FB_init makes a global's initial value read:
 * through an instance local to the code it calls, and through a store with
 * an index that is no constant.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { fbInitLibrary, optionLibrary } from "../support/library-fb-init.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = [
  "+fb_init",
  "+pointer_to",
  "+dynamic_memory",
  "+var_stat",
  "+property",
  "+var_inst",
];

const MAIN = "PROGRAM Main VAR q : INT; END_VAR q := 1; END_PROGRAM\n";

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, { features: FEATURES, ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
}

let tempDir: string;
let pchPath: string;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fbinit-order-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The values of the C++ expressions `shown` once the program is constructed. */
function valuesOf(
  name: string,
  source: string,
  shown: string[],
  options: Partial<CompileOptions> = {},
): string {
  const r = compile(source, { features: FEATURES, ...options });
  expect(r.errors).toEqual([]);
  const dir = path.join(tempDir, name);
  fs.mkdirSync(dir);
  const prints = shown
    .map((e) => `std::printf("%d ", static_cast<int>(${e}));`)
    .join("\n");
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: name,
    mainCode: `#include <cstdio>\nint main() {\nusing namespace strucpp;\nProgram_MAIN m;\n${prints}\nreturn 0;\n}`,
  }).trim();
}

/** FB_H's FB_init stores 7; FB_W's reads the global `gh`; FB_A's takes an argument. */
const BLOCKS = `FUNCTION_BLOCK FB_H
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
v := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_W
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
o := gh.v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT p : INT; END_VAR
o := p;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST_W : STRUCT w : FB_W; END_STRUCT END_TYPE
TYPE T_W : FB_W; END_TYPE
FUNCTION_BLOCK FB_Holder
VAR m : FB_W; END_VAR
METHOD Get : INT
Get := m.o;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Mk : FB_W
END_FUNCTION
FUNCTION_BLOCK FB_M
METHOD Get : INT
VAR a : FB_W; END_VAR
Get := a.o;
END_METHOD
PROPERTY P : INT
GET
VAR a : FB_W; END_VAR
P := a.o;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL mm : FB_M; END_VAR
`;

const get = (vars: string, body: string): string =>
  `FUNCTION Get : INT\n${vars}\n${body}\nEND_FUNCTION\n`;

/** Each way the code of an initial value creates an instance, with the initial value. */
const LOCALS: Array<[string, string, string]> = [
  ["local", get("VAR a : FB_W; END_VAR", "Get := a.o;"), "Get()"],
  ["member", get("VAR a : FB_Holder; END_VAR", "Get := a.Get();"), "Get()"],
  [
    "array",
    get("VAR a : ARRAY[0..1] OF FB_W; END_VAR", "Get := a[1].o;"),
    "Get()",
  ],
  ["struct", get("VAR a : ST_W; END_VAR", "Get := a.w.o;"), "Get()"],
  ["alias", get("VAR a : T_W; END_VAR", "Get := a.o;"), "Get()"],
  ["argument", get("VAR a : FB_A(p := gh.v); END_VAR", "Get := a.o;"), "Get()"],
  ["static", get("VAR_STAT a : FB_W; END_VAR", "Get := a.o;"), "Get()"],
  ["result", get("VAR w : FB_W; END_VAR", "w := Mk(); Get := w.o;"), "Get()"],
  [
    "new",
    get(
      "VAR p : POINTER TO FB_W; END_VAR",
      "p := __NEW(FB_W); Get := p^.o; __DELETE(p);",
    ),
    "Get()",
  ],
  ["method", "", "mm.Get()"],
  ["property", "", "mm.P"],
];

const REFUSED =
  "The initial value of global 'g' reads 'gh' before its FB_init runs (right after the globals created with it); assign 'g' in a program instead";

describe("an initial value calling code that creates an instance", () => {
  it.each(LOCALS)(
    "is refused when that FB_init reads a later instance: %s",
    (_name, code, value) => {
      const source = `${BLOCKS}${code}VAR_GLOBAL g : INT := ${value}; gh : FB_H; END_VAR\n${MAIN}`;
      expect(diagnostics(source).errors).toEqual([REFUSED]);
    },
  );

  it.skipIf(!hasGpp)("is created after an earlier instance's FB_init", () => {
    // One program: each case's code under a name of its own
    const code = LOCALS.map(([name, text]) =>
      text.replace(/\bGet : INT\n(VAR)/, `Get_${name} : INT\n$1`),
    )
      .map((text, i) => text.replace(/\bGet := /g, `Get_${LOCALS[i]![0]} := `))
      .join("");
    const globals = LOCALS.map(
      ([name, , value]) =>
        `g_${name} : INT := ${value.replace(/^Get\(/, `Get_${name}(`)};`,
    ).join(" ");
    expect(
      valuesOf(
        "earlier",
        `${BLOCKS}${code}VAR_GLOBAL gh : FB_H; ${globals} END_VAR\n${MAIN}`,
        LOCALS.map(([name]) => `G_${name.toUpperCase()}`),
      ),
    ).toBe(LOCALS.map(() => "7").join(" "));
  });

  it("is accepted when that FB_init reads no global", () => {
    const source = `${BLOCKS}${get("VAR a : FB_A(p := 3); END_VAR", "Get := a.o;")}VAR_GLOBAL g : INT := Get(); gh : FB_H; END_VAR\n${MAIN}`;
    expect(diagnostics(source)).toEqual({ errors: [], warnings: [] });
  });

  it("is accepted with the feature off, when no FB_init runs", () => {
    const code = get("VAR a : FB_W; END_VAR", "Get := a.o;");
    const source = `${BLOCKS}${code}VAR_GLOBAL g : INT := Get(); gh : FB_H; END_VAR\n${MAIN}`;
    const { errors } = diagnostics(source, {
      features: [...FEATURES, "-fb_init"],
    });
    expect(errors).toEqual([]);
  });

  it.skipIf(!hasGpp)("waits for a METHOD's VAR_INST instance", () => {
    expect(
      valuesOf(
        "var-inst",
        `${BLOCKS}FUNCTION_BLOCK FB_K
METHOD Get : INT
VAR_INST a : FB_H; END_VAR
Get := a.v;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gh : FB_H; kk : FB_K; g : INT := kk.Get(); END_VAR
${MAIN}`,
        ["G"],
      ),
    ).toBe("7");
  });
});

/** A CONFIGURATION global read as `value`; the FB_init of a PROGRAM's member runs `store`. */
const configured = (value: string, store: string): string =>
  `FUNCTION Ix : INT Ix := 1; END_FUNCTION
TYPE T_Rec : STRUCT a : INT; b : ARRAY[0..2] OF INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_S
VAR_EXTERNAL arr : ARRAY[0..2] OF INT; recs : ARRAY[0..2] OF T_Rec; i : INT; END_VAR
METHOD FB_init : BOOL
${store}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR s : FB_S; END_VAR END_PROGRAM
CONFIGURATION C
VAR_GLOBAL arr : ARRAY[0..2] OF INT; recs : ARRAY[0..2] OF T_Rec; i : INT := 1; k : INT := ${value}; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM Inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const maybeStale = (read: string): string =>
  `The initial value of global 'k' reads '${read}' before the FB_init of 'Inst.s', which may store into it (an index is not constant): the value may be stale; assign 'k' in a program instead`;

describe("an initial value read before a PROGRAM member's FB_init stores", () => {
  it.each([
    ["a store with a call index", "arr[1]", "arr[Ix()] := 7;", "arr"],
    ["a store with a variable index", "arr[1]", "arr[i] := 7;", "arr"],
    ["a read with a variable index", "arr[i]", "arr[1] := 7;", "arr"],
    ["a field of an element", "recs[1].a", "recs[Ix()].a := 7;", "recs"],
  ])("warns that it may be stale: %s", (_name, value, store, read) => {
    expect(diagnostics(configured(value, store))).toEqual({
      errors: [],
      warnings: [maybeStale(read)],
    });
  });

  it.each([
    ["another constant index", "arr[2]", "arr[1] := 7;"],
    ["another field", "recs[1].a", "recs[Ix()].b[0] := 7;"],
    ["the index variable", "i", "arr[i] := 7;"],
  ])("says nothing of %s", (_name, value, store) => {
    expect(diagnostics(configured(value, store))).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it("names the certain store where there is one too", () => {
    expect(
      diagnostics(configured("arr[1]", "arr[Ix()] := 7; arr[1] := 3;"))
        .warnings,
    ).toEqual([
      "The initial value of global 'k' reads 'arr' before the FB_init of 'Inst.s' stores into it (the PROGRAM instances are created after the globals); assign 'k' in a program instead",
    ]);
  });

  it("warns of a file-level global that a PROGRAM created with the globals needs", () => {
    const source = `FUNCTION Ix : INT Ix := 1; END_FUNCTION
FUNCTION_BLOCK FB_S
METHOD FB_init : BOOL
arr[Ix()] := 7;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL arr : ARRAY[0..2] OF INT; k : INT := arr[1]; s : FB_S; z : INT := Fp(); END_VAR
FUNCTION Fp : INT Main(); Fp := 1; END_FUNCTION
PROGRAM Main VAR q : INT := k; END_VAR q := 1; END_PROGRAM
`;
    expect(
      diagnostics(source, { features: [...FEATURES, "+program_methods"] }),
    ).toEqual({
      errors: [],
      warnings: [maybeStale("arr").replace("Inst.s", "s")],
    });
  });
});

const LIBRARY = `FUNCTION_BLOCK FB_Q
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
v := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Count
METHOD FB_init : BOOL
total := total + 1;
END_METHOD
METHOD Four : INT
Four := 4;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL lg : FB_Q; total : INT; counter : FB_Count; END_VAR
FUNCTION Rd : INT Rd := lg.v; END_FUNCTION
FUNCTION Rd2 : INT Rd2 := Rd(); END_FUNCTION
VAR_GLOBAL late : INT := lg.v; END_VAR
FUNCTION RdLate : INT RdLate := late; END_FUNCTION
FUNCTION NoRd : INT NoRd := counter.Four(); END_FUNCTION
FUNCTION Local : INT VAR a : FB_Q; END_VAR Local := a.v; END_FUNCTION
FUNCTION_BLOCK FB_R
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
M := lg.v;
END_METHOD
METHOD N : INT
N := 1;
END_METHOD
PROPERTY P : INT
GET
P := lg.v;
END_GET
END_PROPERTY
o := lg.v;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C
VAR_OUTPUT o : INT := Rd(); END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_I
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
o := lg.v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Y
VAR m : FB_Q; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Plain
VAR_OUTPUT v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Hide
VAR_OUTPUT lg : INT := 6; END_VAR
END_FUNCTION_BLOCK
TYPE ST_Q : STRUCT q : FB_Q; END_STRUCT END_TYPE
`;
const LIBRARY2 = `FUNCTION Rd3 : INT Rd3 := Rd(); END_FUNCTION
FUNCTION_BLOCK FB_R2 EXTENDS FB_R
END_FUNCTION_BLOCK
`;

describe("code reading a library's global instance before its FB_init", () => {
  let libraries: StlibArchive[];
  beforeAll(() => {
    const first = fbInitLibrary("L1", LIBRARY);
    libraries = [first, fbInitLibrary("L2", LIBRARY2, [first])];
  });

  const refused = (name: string): string =>
    `The initial value of global '${name}' reads 'lg' before its FB_init runs (after the globals of the program are created); assign '${name}' in a program instead`;
  const my = (vars: string, body: string): string =>
    `FUNCTION My : INT VAR ${vars} END_VAR ${body} END_FUNCTION\n`;
  const inst = (type: string): string => `VAR_GLOBAL inst : ${type}; END_VAR\n`;
  const derived = (body: string): string =>
    `FUNCTION_BLOCK FB_X EXTENDS FB_R\n${body}\nEND_FUNCTION_BLOCK\n${inst("FB_X")}`;

  it.each([
    ["a library FUNCTION", "", "Rd()"],
    ["a library FUNCTION calling another", "", "Rd2()"],
    ["a FUNCTION of a library using that one", "", "1 + Rd3()"],
    ["a program FUNCTION naming it", my("", "My := lg.v;"), "My()"],
    [
      "a program FUNCTION with a VAR_EXTERNAL",
      "FUNCTION My : INT VAR_EXTERNAL lg : FB_Q; END_VAR My := lg.v; END_FUNCTION\n",
      "My()",
    ],
    ["a program FUNCTION calling one", my("", "My := Rd();"), "My()"],
    ["a METHOD", inst("FB_R"), "inst.M()"],
    ["a PROPERTY", inst("FB_R"), "inst.P"],
    ["a METHOD of another library's base", inst("FB_R2"), "inst.M()"],
    ["an inherited METHOD", derived(""), "inst.M()"],
    [
      "a METHOD calling an inherited one",
      derived("METHOD Z : INT Z := M(); END_METHOD"),
      "inst.Z()",
    ],
    ["a body", my("a : FB_R;", "a(); My := a.o;"), "My()"],
    ["a member's initial value", my("a : FB_C;", "My := a.o;"), "My()"],
    ["a local's FB_init", my("a : FB_I;", "My := a.o;"), "My()"],
  ])("is refused in an initial value: %s", (_name, code, value) => {
    expect(
      diagnostics(`${code}VAR_GLOBAL g : INT := ${value}; END_VAR\n${MAIN}`, {
        libraries,
      }).errors,
    ).toEqual([refused("g")]);
  });

  it("is refused for a library variable set after an FB_init", () => {
    expect(
      diagnostics(`VAR_GLOBAL g : INT := RdLate(); END_VAR\n${MAIN}`, {
        libraries,
      }).errors,
    ).toEqual([refused("g").replace("'lg'", "'late'")]);
  });

  it("is refused where a member's initial value calls it", () => {
    for (const [code, type] of [
      ["", "FB_C"],
      [
        "FUNCTION_BLOCK FB_K VAR_OUTPUT o : INT := Rd(); END_VAR END_FUNCTION_BLOCK\n",
        "FB_K",
      ],
    ]) {
      expect(
        diagnostics(`${code}${inst(type!)}${MAIN}`, { libraries }).errors,
      ).toEqual([refused("inst")]);
    }
  });

  it.skipIf(!hasGpp)("is accepted where nothing stale is read", () => {
    expect(
      valuesOf(
        "library-reads",
        `FUNCTION_BLOCK FB_H
VAR_OUTPUT v : INT; END_VAR
METHOD FB_init : BOOL
v := 7;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT p : INT; END_VAR
o := p;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_X EXTENDS FB_R
METHOD M : INT
M := 9;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_HX EXTENDS FB_Hide
METHOD Get : INT
Get := lg;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Own : INT Own := counter.Four(); END_FUNCTION
VAR_GLOBAL
  r1 : FB_R; x1 : FB_X; i1 : FB_I; a1 : FB_A(p := Rd());
  g1 : INT := NoRd(); g2 : INT := Local(); g3 : INT := r1.N(); g4 : INT := x1.M(); g5 : INT := Own();
  hx : FB_HX; g6 : INT := hx.Get();
  h1 : FB_H; late1 : INT := h1.v + Rd(); late2 : INT := late1 + Rd();
END_VAR
PROGRAM Main VAR q : INT := Rd(); END_VAR q := q; END_PROGRAM
`,
        [
          "G1",
          "G2",
          "G3",
          "G4",
          "G5",
          "G6",
          "I1.O",
          "A1.O",
          "LATE1",
          "LATE2",
          "m.Q",
        ],
        { libraries },
      ),
    ).toBe("4 7 1 9 4 6 7 7 14 21 7");
  });

  it("records what each code reads", () => {
    const [first, second] = libraries.map((l) => l.manifest);
    const read = (first!.functions ?? [])
      .filter((f) => f.fbInitReads !== undefined)
      .map((f) => [f.name.toUpperCase(), f.fbInitReads]);
    expect(read).toEqual([
      ["RD", ["LG"]],
      ["RD2", ["LG"]],
      ["RDLATE", ["LATE"]],
    ]);
    const block = (m: typeof first, name: string) =>
      m!.functionBlocks.find((f) => f.name.toUpperCase() === name);
    const codeOfR = { "()": ["LG"], M: ["LG"], "GET P": ["LG"] };
    expect(block(first, "FB_R")?.fbInitCodeReads).toEqual(codeOfR);
    expect(block(second, "FB_R2")?.fbInitCodeReads).toEqual(codeOfR);
    expect(block(first, "FB_C")?.fbInitReads).toEqual(["LG"]);
    expect(block(first, "FB_PLAIN")).not.toHaveProperty("fbInitCodeReads");
  });
});

describe("a library's FB_init with the feature fb_init off", () => {
  const off = { features: [...FEATURES, "-fb_init"] };
  const message = (what: string): string =>
    `The FB_init of ${what} is not run unless the feature fb_init is on`;
  const block = (name: string): string =>
    message(`library FUNCTION_BLOCK '${name}'`);
  const main = (vars: string, body = ""): string =>
    `PROGRAM Main VAR ${vars} x : INT; END_VAR ${body} x := x; END_PROGRAM\n`;

  describe.each([
    ["built with it", ["+fb_init"]],
    ["built without it", ["-fb_init"]],
  ])("%s", (_name, features) => {
    let libraries: StlibArchive[];
    beforeAll(() => {
      libraries = [optionLibrary("L1", LIBRARY, features)];
    });

    it.each([
      ["an instance, once", main("a : FB_Q; b : FB_Q;"), block("FB_Q")],
      ["one holding another", main("a : FB_Y;"), block("FB_Y")],
      ["an ARRAY", main("a : ARRAY[0..1] OF FB_Q;"), block("FB_Q")],
      [
        "a library STRUCT",
        main("a : ST_Q;"),
        message("the instances library STRUCT 'ST_Q' holds"),
      ],
      [
        "__NEW",
        main("p : POINTER TO FB_Q;", "p := __NEW(FB_Q);"),
        block("FB_Q"),
      ],
      [
        "a base",
        `FUNCTION_BLOCK FB_X EXTENDS FB_Q END_FUNCTION_BLOCK\n${main("a : FB_X;")}`,
        block("FB_Q"),
      ],
      [
        "a FUNCTION's local",
        `FUNCTION F : INT VAR a : FB_Q; END_VAR F := a.v; END_FUNCTION\n${main("")}`,
        block("FB_Q"),
      ],
      [
        "a library global",
        main("", "x := lg.v;"),
        message("library global 'lg'"),
      ],
    ])("warns of %s", (_what, source, expected) => {
      expect(diagnostics(source, { ...off, libraries })).toEqual({
        errors: [],
        warnings: [expected],
      });
    });

    it.each([
      ["a block without FB_init", main("a : FB_Plain;")],
      ["a pointer", main("p : POINTER TO FB_Q;")],
      ["a variable hiding the global", main("lg : INT;", "x := lg;")],
      ["another library global", main("", "x := total;")],
      [
        "a member of a library base hiding the global",
        `FUNCTION_BLOCK FB_HX EXTENDS FB_Hide METHOD Get : INT Get := lg; END_METHOD END_FUNCTION_BLOCK\n${main("a : FB_HX;")}`,
      ],
      ["a library it does not use", main("")],
    ])("says nothing of %s", (_what, source) => {
      expect(diagnostics(source, { ...off, libraries })).toEqual({
        errors: [],
        warnings: [],
      });
    });
  });

  it("warns of a library FUNCTION reading its global instance", () => {
    const libraries = [fbInitLibrary("L1", LIBRARY)];
    expect(
      diagnostics(main("", "x := Rd();"), { ...off, libraries }).warnings,
    ).toEqual([message("library global 'lg'")]);
    expect(diagnostics(main("a : FB_Q;", "x := Rd();"), { libraries })).toEqual(
      { errors: [], warnings: [] },
    );
  });
});
