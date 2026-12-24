/**
 * Calls in IL bodies (positional arguments of CAL, functions used as
 * instructions with operands), selections of two literals, the arguments of
 * the runtime's date and time helpers, mixed-sign products, BOOL beside a
 * number, enumerations as text, REF= to a global REF_TO, an ARRAY[*] of an
 * INTERFACE and constants outside an input's subrange.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile, type CompileOptions } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  iec3: { dialect: "iec-3" },
  twincat: { dialect: "iec-3", features: TWINCAT },
};

const errorsOf = (src: string, options: Partial<CompileOptions> = {}) =>
  compile(src, options).errors.map((e) => `${e.line}: ${e.message}`);
const warningsOf = (src: string, options: Partial<CompileOptions> = {}) =>
  compile(src, options).warnings.map((e) => `${e.line}: ${e.message}`);

let tempDir: string;
let pchPath: string;
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fnil-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** Runs PROGRAM Main once and gives the integer (or BOOL) variables `vars`. */
function run(
  src: string,
  vars: string[],
  options: Partial<CompileOptions> = {},
): string {
  const result = compile(src, { headerFileName: "generated.hpp", ...options });
  expect(result.errors).toEqual([]);
  const print = vars.map((v) => `std::cout << +p.${v}.get() << ' ';`).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `fnil_${count++}`,
    mainCode: `#include <iostream>\nint main() {\n using namespace strucpp;\n Program_MAIN p;\n p.run();\n ${print}\n return 0;\n}\n`,
  });
}

const SUM3 = `FUNCTION F : INT
VAR_INPUT a, b, c : INT; END_VAR
F := a * 100 + b * 10 + c;
END_FUNCTION
FUNCTION_BLOCK FBX
VAR_INPUT a, c : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a * 10 + c;
END_FUNCTION_BLOCK
`;

/** A PROGRAM with an IL body behind the declarations of SUM3 (line 13 is its first). */
const il = (body: string, vars = "r : INT;"): string =>
  `${SUM3}PROGRAM Main
VAR b : FBX; ${vars} END_VAR

${body}
END_PROGRAM
`;

describeIfGpp("calls in IL that run", () => {
  it.each(Object.keys(SETS))("passes operands and arguments (%s)", (set) => {
    const src = il(
      `CAL b(5)
LD b.o
ST r1
CAL b(4, c := 3)
LD b.o
ST r2
LD 5
MAX 3
ST r3
LD 1
F 2, 3
ST r4
LD 9
F(a := 1, b := MAX(1, 2), c := 3) (* the accumulator is not used *)
ADD 1 // and goes on
ST r5
CAL b(
  a := 2, // over
  c := 7,
  o => r6
)
LD -4
ABS
LIMIT 1, 3
ST r7
LD T#5s
SUB_TIME T#2s
ST t
LD 'a$',b'
CONCAT '(,', '(*\\*)'
LEN
ST r8`,
      "r1, r2, r3, r4, r5, r6, r7, r8 : INT; t : TIME;",
    ).replace("LIMIT 1, 3", "LIMIT 9, 3");
    expect(
      run(
        src,
        ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "T"],
        SETS[set],
      ),
    ).toBe("50 43 5 123 124 27 3 11 3000");
  });

  it("passes them in a body with jumps and in a FUNCTION", () => {
    const src = `FUNCTION G : INT
VAR_INPUT a : INT; END_VAR
LD a
MAX 3
ST G
END_FUNCTION
${il(`LD TRUE
CALC b(6)
JMPC over
CAL b(1)
over: LD b.o
MIN 50
G
ST r`)}`;
    expect(run(src, ["R"])).toBe("50");
  });
});

describe("calls in IL that are refused", () => {
  it("reports an argument at its line", () => {
    expect(errorsOf(il("CAL b(\n a := 2,\n c := nope\n)"))).toEqual([
      "15: Undeclared variable 'nope'",
    ]);
    expect(errorsOf(il("LD 1\nMAX nope\nST r"))).toEqual([
      "14: Undeclared variable 'nope'",
    ]);
  });
  it("refuses a value by position in parentheses, an empty one and an open list", () => {
    expect(errorsOf(il("LD 1\nF(2, 3)\nST r"))).toEqual([
      "14: 'F(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: 'F value'",
    ]);
    expect(errorsOf(il("CAL b(a := 1, , c := 3)"))).toEqual([
      "13: Invalid CAL syntax: CAL b(a := 1, , c := 3)",
    ]);
    expect(errorsOf(il("CAL b(a := 1,\nLD r"))).toEqual([
      "13: Missing ')' of the call: CAL b(a := 1,",
    ]);
  });
  it("counts the operands", () => {
    expect(errorsOf(il("LD 1\nF 2\nST r"))).toEqual([
      "14: 'F' is missing required input: C",
    ]);
    expect(errorsOf(il("LD 1\nF 2, 3, 4\nST r")).length).toBe(1);
  });
});
