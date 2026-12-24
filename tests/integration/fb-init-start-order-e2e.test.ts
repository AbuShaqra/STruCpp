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
