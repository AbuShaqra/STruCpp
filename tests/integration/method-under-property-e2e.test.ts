/**
 * method_under_property: a METHOD named like a PROPERTY its block inherits is
 * accepted with a warning, as in TwinCAT: the name stays the PROPERTY and the
 * METHOD cannot be called. Without the feature it is an error.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const twincat = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);
const TWINCAT: Partial<CompileOptions> = {
  dialect: "iec-3",
  features: twincat,
};
const WITHOUT: Partial<CompileOptions> = {
  dialect: "iec-3",
  features: twincat.filter((f) => f !== "+method_under_property"),
};

const CLASH =
  "METHOD 'Reset' of FUNCTION_BLOCK 'FB_B' has the name of PROPERTY 'Reset' it inherits from 'FB_A'";
const WARNING = `${CLASH}, which hides it, so it cannot be called; rename one of them`;

const BASE = `INTERFACE I_R
PROPERTY PUBLIC Reset : INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_A
VAR n : INT := 7; END_VAR
PROPERTY PUBLIC Reset : INT
GET
Reset := n;
END_GET
SET
n := Reset;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const DERIVED = `FUNCTION_BLOCK FB_B EXTENDS FB_A IMPLEMENTS I_R
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC Reset : DINT
VAR_INPUT k : INT; END_VAR
Reset := k + 5;
Reset := Reset * 2;
END_METHOD
o := Reset * 10 + THIS^.Reset;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C EXTENDS FB_B
METHOD PUBLIC Reset : BOOL
Reset := TRUE;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b : FB_B; c : FB_C; i : I_R; r : ARRAY[1..5] OF INT; END_VAR
b();
i := c;
r[1] := b.Reset; r[2] := b.o;
c.Reset := 4;
r[3] := c.Reset; r[4] := i.Reset;
b.Reset := 3; b();
r[5] := b.o;
END_PROGRAM
`;

const compileWith = (source: string, options: Partial<CompileOptions>) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options: Partial<CompileOptions>) =>
  compileWith(source, options).errors.map((e) => e.message);

describe("method_under_property", () => {
  it("is a warning with the feature and an error without it", () => {
    const on = compileWith(BASE + DERIVED, TWINCAT);
    expect(on.errors).toEqual([]);
    expect(on.warnings.map((w) => w.message)).toContain(WARNING);
    expect(on.cppCode + on.headerCode).not.toMatch(/HIDDEN_IN/i);
    const refusal = `${CLASH}; rename one of them`;
    expect(errorsOf(BASE + DERIVED, WITHOUT)).toContain(refusal);
    expect(errorsOf(BASE + DERIVED, { dialect: "iec-3" })).toContain(refusal);
    expect(errorsOf(BASE + DERIVED, {})).toContain(refusal);
  });

  it.each([
    [
      "i := c;",
      "i := c; r[1] := b.Reset();",
      "Function block 'FB_B' has no method 'Reset'",
    ],
    [
      "i := c;",
      "i := c; r[1] := c.Reset();",
      "Function block 'FB_C' has no method 'Reset'",
    ],
    [
      "o := Reset *",
      "o := THIS^.Reset() *",
      "Function block 'FB_B' has no method 'Reset'",
    ],
    [
      "o := Reset *",
      "o := Reset() *",
      "Cannot call 'Reset': it is a PROPERTY, not a function or function block instance",
    ],
  ])("refuses a call of the METHOD (%s -> %s)", (from, to, message) => {
    expect(errorsOf(BASE + DERIVED.replace(from, to), TWINCAT)).toEqual([
      message,
    ]);
  });

  it("checks the body of the METHOD and names it as declared", () => {
    const messages = errorsOf(
      BASE + DERIVED.replace("Reset := k + 5;", "Reset := missing;"),
      TWINCAT,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("missing");
    expect(messages[0]).not.toMatch(/HIDDEN_IN/i);
  });

  it("keeps the refusal of both in one block", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB
METHOD PUBLIC X : INT
X := 2;
END_METHOD
PROPERTY PUBLIC X : INT
GET
X := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`,
        TWINCAT,
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FB' has both METHOD 'X' and PROPERTY 'X'; rename one of them",
    ]);
  });

  it("leaves a METHOD beside a PRIVATE PROPERTY of the base callable", () => {
    const source = `FUNCTION_BLOCK FA
PROPERTY PRIVATE X : INT
GET
X := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC X : INT
X := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
r := f.X();
END_PROGRAM
`;
    expect(errorsOf(source, TWINCAT)).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("a METHOD under a PROPERTY, run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mup-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    options: Partial<CompileOptions>,
    testName: string,
  ): string => {
    const result = compileWith(source, options);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 1; i <= 5; i++) std::cout << p.R[i].get() << ' ';
}
`,
    }).trim();
  };
  const [BLOCKS, MAIN] = DERIVED.split(/(?=PROGRAM Main)/) as [string, string];
  const library = (source: string) => {
    const lib = compileStlib([{ source, fileName: "lib.st" }], {
      name: "rlib",
      version: "1.0.0",
      namespace: "rlib",
      ...TWINCAT,
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    return { ...TWINCAT, libraries: [lib.archive] };
  };

  it("reads the PROPERTY everywhere", () => {
    expect(run(BASE + DERIVED, TWINCAT, "sources")).toBe("7 77 4 4 33");
  });

  it("does so over the PROPERTY of a library block", () => {
    const options = library(BASE);
    expect(run(DERIVED, options, "base")).toBe("7 77 4 4 33");
    expect(
      errorsOf(DERIVED.replace("i := c;", "i := c; b.Reset();"), options),
    ).toEqual(["Function block 'FB_B' has no method 'Reset'"]);
    expect(
      errorsOf(
        DERIVED.replace("o := Reset *", "o := THIS^.Reset() *"),
        options,
      ),
    ).toEqual(["Function block 'FB_B' has no method 'Reset'"]);
    expect(
      errorsOf(DERIVED.replace("o := Reset *", "o := Reset() *"), options),
    ).toEqual([
      "Cannot call 'Reset': it is a PROPERTY, not a function or function block instance",
    ]);
  });

  it("does so where the library has both blocks", () => {
    const options = library(BASE + BLOCKS);
    expect(run(MAIN, options, "both")).toBe("7 77 4 4 33");
    expect(
      errorsOf(MAIN.replace("i := c;", "i := c; b.Reset();"), options),
    ).toEqual(["Function block 'FB_B' has no method 'Reset'"]);
    expect(
      errorsOf(MAIN.replace("i := c;", "i := c; r[1] := c.Reset();"), options),
    ).toEqual(["Function block 'FB_C' has no method 'Reset'"]);
  });
});
